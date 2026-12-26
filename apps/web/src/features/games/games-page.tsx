import { SectionPage } from "@/components/section";
import { gameScreens } from "./screens";

export default function GamesPage() {
  return (
    <SectionPage
      title="Games"
      description="A few small games to pass the time, for one or for the household. They need no connection, and nothing is sent anywhere but this Outpost."
      screens={gameScreens}
    >
      The allotment, the Steading's settlement and each game's tally of wins are kept on this Outpost for the whole household, so every
      device sees the same. A game of Solitaire, Peg solitaire, Sudoku, Draughts, Chess or Pairs still being played stays on the device it
      is being played on, so two people can play at once. Snake keeps its speed, its edges and its best scores on the device, but not a game
      being played. Skerry's progress and Fishing's catch log are kept on the device too.
    </SectionPage>
  );
}
